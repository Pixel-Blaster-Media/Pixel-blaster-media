"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  CloudUpload,
  Download,
  Link2,
  LockKeyhole,
  Play,
  Plus,
  X,
} from "lucide-react";
import VideoDelivery from "@/components/media/VideoDelivery";
import s from "@/components/media/Videos.module.css";
import { dropboxFileTitle, type VideoItem } from "@/lib/booking/videos";
import {
  movieName,
  requestVideo,
  uploadMovie,
  validMovie,
  videoError,
  type PendingFilm,
} from "@/lib/booking/video-upload";

type Props = {
  bookingId: string;
  items: VideoItem[];
  hosting: boolean;
  download: boolean;
  cancelled: boolean;
};
const sources = {
  mp4: {
    name: "MP4 file",
    icon: CloudUpload,
    url: "",
    hint: "Upload up to 5 GB and 20 minutes per film. Cloudflare Stream stores and plays the video. Add a separate download to share the original file.",
  },
  dropbox: {
    name: "Dropbox",
    icon: Download,
    url: "https://www.dropbox.com/scl/fi/…",
    hint: "Downloads start directly from Dropbox. Folders download as a ZIP. Playback needs a shared MP4 and gives viewers access to the original.",
  },
  youtube: {
    name: "YouTube",
    icon: Play,
    url: "https://youtu.be/…",
    hint: "Use a video or Shorts link. Check that YouTube allows embedding and the video is public or unlisted.",
  },
  vimeo: {
    name: "Vimeo",
    icon: Play,
    url: "https://vimeo.com/…",
    hint: "Include the full unlisted link. Allow embedding on pixelblastermedia.com and any sites that will use the code.",
  },
  link: {
    name: "Other link",
    icon: Link2,
    url: "https://…",
    hint: "Drive, WeTransfer, social video or another HTTPS link. Check the file permissions before delivery.",
  },
};
type Source = keyof typeof sources;
type Edit = {
  action: "rename" | "remove" | "share" | "unshare" | "website" | "hide";
  id: string;
  label: string;
  hosted: boolean;
};
const editText = {
  rename: [
    "Rename",
    "Use a short title so the client can tell each version apart.",
  ],
  remove: [
    "Remove",
    "This removes the video from the booking and delivery. Previously sent emails cannot be recalled.",
  ],
  share: [
    "Create public link",
    "Anyone with the link or embed code will be able to watch without signing in. The listing page is a separate choice.",
  ],
  unshare: [
    "Revoke public link",
    "The watch link and embed code will stop working. This also removes the player from the listing page. Playback already authorized may continue for up to an hour.",
  ],
  website: [
    "Show on listing",
    "This video will appear publicly if the listing is published with the Video section enabled.",
  ],
  hide: [
    "Hide from listing",
    "This removes it from the listing page. The separate public link will still work.",
  ],
};

function Unfinished({
  row,
  cancelled,
  bookingId,
  done,
  remove,
  busy,
}: {
  row: PendingFilm;
  cancelled: boolean;
  bookingId: string;
  done: () => void;
  remove: () => void;
  busy: boolean;
}) {
  const [check, setCheck] = useState(0);
  const [status, setStatus] = useState("");
  const [checking, setChecking] = useState(false);
  const uploading = !cancelled && row.state === "uploading";
  useEffect(() => {
    if (!uploading) return;
    const controller = new AbortController();
    let next: ReturnType<typeof setTimeout>;
    let attempts = 0;
    async function poll() {
      if (document.hidden) {
        next = setTimeout(poll, 10000);
        return;
      }
      setChecking(true);
      try {
        const result = await requestVideo(
          bookingId,
          { action: "finish", id: row.id },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (result.status === "ready") {
          done();
          return;
        }
        if (result.status === "processing") {
          setStatus(
            "Processing for playback. It will appear in the portal when ready.",
          );
          if (++attempts < 100) next = setTimeout(poll, 10000);
          else setStatus("Still processing. Check again in a few minutes.");
        } else if (result.status === "waiting") {
          setStatus(
            Date.parse(row.expires_at) <= Date.now()
              ? "This upload expired. Remove it and start again."
              : "Waiting for the rest of this file. Add the same MP4 again to resume.",
          );
        } else
          setStatus(
            "This file could not be processed. Remove it and check the video format and duration.",
          );
      } catch (err) {
        if (!controller.signal.aborted) setStatus(videoError(err));
      } finally {
        if (!controller.signal.aborted) setChecking(false);
      }
    }
    void poll();
    return () => {
      clearTimeout(next);
      controller.abort();
    };
  }, [bookingId, check, done, row.id, row.expires_at, uploading]);
  return (
    <div className={s.pending}>
      <b>{row.title}</b>
      <p className={s.hint} role="status">
        {row.state === "removing"
          ? "Removed from delivery. Hosting cleanup is pending."
          : cancelled
            ? "Unfinished upload on a cancelled booking."
            : uploading
              ? status || "Checking upload…"
              : "Preparing the upload. If this stays here, remove it and try again."}
      </p>
      <div className={s.tools}>
        {uploading && (
          <button
            type="button"
            className={s.text}
            disabled={busy || checking}
            onClick={() => setCheck((n) => n + 1)}
          >
            Check status
          </button>
        )}
        <button
          type="button"
          className={s.danger}
          disabled={busy}
          onClick={remove}
        >
          {row.state === "removing" ? "Retry cleanup" : "Remove upload"}
        </button>
      </div>
    </div>
  );
}

export default function VideoLinksSection({
  bookingId,
  items,
  hosting,
  download,
  cancelled,
}: Props) {
  const router = useRouter();
  const modal = useRef<HTMLDialogElement>(null);
  const transfer = useRef<AbortController | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [pending, setPending] = useState<PendingFilm[]>([]);
  const [progress, setProgress] = useState<{
    title: string;
    percent: number;
  } | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [fileTitle, setFileTitle] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [formVersion, setFormVersion] = useState(0);

  useEffect(() => {
    if (!hosting) return;
    const controller = new AbortController();
    requestVideo(bookingId, undefined, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPending(result.pending ?? []);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(videoError(err));
      });
    return () => controller.abort();
  }, [bookingId, hosting, cancelled, revision]);

  useEffect(() => {
    function leave(event: BeforeUnloadEvent) {
      if (transfer.current) {
        event.preventDefault();
        event.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("beforeunload", leave);
      transfer.current?.abort();
    };
  }, []);

  const refreshed = useCallback(() => {
    setRevision((n) => n + 1);
    router.refresh();
  }, [router]);
  const completed = useCallback(() => {
    setNotice("Video ready in the portal. No email was sent.");
    refreshed();
  }, [refreshed]);

  function open(next: Source | null = null, change: Edit | null = null) {
    setSource(next);
    setEdit(change);
    setFiles([]);
    setFileTitle("");
    setFormVersion((n) => n + 1);
    setFormError("");
    setError("");
    setNotice("");
    if (!modal.current?.open) modal.current?.showModal();
  }
  function editItem(item: VideoItem, action: Edit["action"]) {
    open(null, {
      id: item.id,
      label: item.label,
      action,
      hosted: item.provider === "Pixel Blaster",
    });
  }
  async function change(body: object, success: string, addAnother = false) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    setFormError("");
    try {
      await requestVideo(bookingId, body);
      if (addAnother) open("dropbox");
      else modal.current?.close();
      setNotice(success);
    } catch (err) {
      if (modal.current?.open) setFormError(videoError(err));
      else setError(videoError(err));
    } finally {
      setBusy(false);
      refreshed();
    }
  }
  async function startUpload(title: string) {
    if (!files.length || files.some((file) => !validMovie(file))) {
      setFormError("Choose MP4 videos up to 5 GB each.");
      return;
    }
    setBusy(true);
    const controller = new AbortController();
    transfer.current = controller;
    modal.current?.close();
    let count = 0;
    try {
      for (const file of files) {
        const label = files.length === 1 && title ? title : movieName(file);
        const current =
          files.length > 1
            ? count + 1 + " of " + files.length + " · " + label
            : label;
        setProgress({ title: current, percent: 0 });
        await uploadMovie(
          bookingId,
          file,
          label,
          controller.signal,
          (percent) => setProgress({ title: current, percent }),
        );
        count++;
        setRevision((n) => n + 1);
      }
      setNotice(
        "Transfer complete. You can leave this tab while Booking finishes processing your videos.",
      );
    } catch (err) {
      setError(
        (count ? count + " uploaded. " : "") +
          (controller.signal.aborted
            ? "Upload paused. Select the same MP4 to resume."
            : videoError(err)),
      );
    } finally {
      transfer.current = null;
      setProgress(null);
      setBusy(false);
      setFiles([]);
      refreshed();
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(
      event.currentTarget,
      (event.nativeEvent as SubmitEvent).submitter,
    );
    const title = String(form.get("title") ?? "").trim();
    if (edit) {
      void change(
        { action: edit.action, id: edit.id, title },
        edit.action === "remove"
          ? "Removed from this booking."
          : "Video updated.",
      );
      return;
    }
    if (source === "mp4") {
      void startUpload(title);
      return;
    }
    if (!source) return;
    const play = form.get("play") === "on";
    const addAnother = source === "dropbox" && form.has("another");
    const fallback =
      source === "dropbox" || source === "link"
        ? play
          ? "Property film"
          : "Video download"
        : sources[source].name + " video";
    const label = title || fileTitle || fallback;
    void change(
      {
        action: "add",
        source,
        title: label,
        url: form.get("url"),
        play,
        download: form.get("download") === "on",
      },
      addAnother
        ? `Added “${label}”. No email was sent.`
        : "Added to the booking. No email was sent.",
      addAnother,
    );
  }
  function manage(item: VideoItem, isMain: boolean) {
    const hosted = item.provider === "Pixel Blaster";
    const canPublish =
      hosted ||
      item.provider === "YouTube" ||
      item.provider === "Vimeo" ||
      !!item.share;
    return (
      <div className={s.tools}>
        {!cancelled && (
          <button
            type="button"
            className={s.text}
            disabled={busy}
            onClick={() => editItem(item, "rename")}
          >
            Rename
          </button>
        )}
        {item.streaming && !item.main && !cancelled && (
          <button
            type="button"
            disabled={busy}
            className={s.text}
            onClick={() =>
              void change(
                { action: "main", id: item.id },
                "Main video updated.",
              )
            }
          >
            {isMain ? "Keep as main" : "Make main video"}
          </button>
        )}
        {hosted && (item.share || (!cancelled && download)) && (
          <button
            type="button"
            disabled={busy}
            className={s.text}
            onClick={() => editItem(item, item.share ? "unshare" : "share")}
          >
            {item.share ? "Revoke public link" : "Create public link"}
          </button>
        )}
        {!cancelled &&
          canPublish &&
          item.share &&
          (download || item.website) && (
            <button
              type="button"
              disabled={busy}
              className={s.text}
              onClick={() => editItem(item, item.website ? "hide" : "website")}
            >
              {item.website ? "Hide from listing" : "Show on listing"}
            </button>
          )}
        <button
          type="button"
          className={s.danger}
          disabled={busy}
          aria-label={"Remove " + item.label}
          onClick={() => editItem(item, "remove")}
        >
          Remove
        </button>
      </div>
    );
  }
  const choices = (Object.keys(sources) as Source[]).filter(
    (key) => key !== "mp4" || hosting,
  );
  const picker = (
    <div className={s.choice}>
      {choices.map((key) => {
        const Icon = sources[key].icon;
        return (
          <button
            type="button"
            disabled={busy}
            key={key}
            onClick={() => open(key)}
          >
            <Icon size={17} />
            {sources[key].name}
          </button>
        );
      })}
    </div>
  );
  return (
    <section className={s.studio} aria-label="Manage booking videos">
      <div className={s.bar}>
        <span className={s.kicker}>Video delivery</span>
        <div className={s.tools}>
          {!cancelled && !!items.length && (
            <a
              className={s.text}
              href={"/admin/bookings/" + bookingId + "/preview?tab=videos"}
              target="_blank"
              rel="noreferrer"
            >
              Realtor view <ArrowUpRight size={15} />
            </a>
          )}
          {!cancelled && (
            <button
              type="button"
              className={s.primary}
              disabled={busy}
              onClick={() => open()}
            >
              <Plus size={17} />
              Add video
            </button>
          )}
        </div>
      </div>
      {notice && (
        <p className={s.notice} role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      {progress && (
        <div className={s.pending}>
          <div className={s.pendingHead}>
            <b>{progress.title}</b>
            <span>{progress.percent}%</span>
          </div>
          <progress
            aria-label="Video upload"
            value={progress.percent}
            max={100}
          />
          <p className={s.hint}>
            Keep this tab open until the transfer finishes. You can resume with
            the same file.
          </p>
          <button
            type="button"
            className={s.secondary}
            onClick={() => transfer.current?.abort()}
          >
            Pause upload
          </button>
        </div>
      )}
      {!progress &&
        pending.map((row) => (
          <Unfinished
            key={row.id}
            row={row}
            cancelled={cancelled}
            bookingId={bookingId}
            busy={busy}
            done={completed}
            remove={() =>
              open(null, {
                action: "remove",
                id: row.id,
                label: row.title,
                hosted: true,
              })
            }
          />
        ))}
      {cancelled ? (
        <p className={s.note}>
          This booking was cancelled. Hosted playback is disabled.
        </p>
      ) : (
        !download && (
          <p className={s.note}>
            <LockKeyhole size={15} />
            View only. Direct files, Dropbox playback and public sharing are
            paused until downloads are enabled.
          </p>
        )
      )}
      {items.length ? (
        <VideoDelivery
          items={items}
          canCopy={download && !cancelled}
          manage={manage}
        />
      ) : (
        !cancelled &&
        !progress &&
        !pending.length && (
          <div className={s.empty}>
            <h2>Add your first video</h2>
            <p className={s.hint}>
              Send several videos in one email. Each title links to its own
              video or download.
            </p>
          </div>
        )
      )}
      {!cancelled && !progress && (
        <div className={s.form}>
          <b>Add to this delivery</b>
          {picker}
          <p className={s.note}>
            <LockKeyhole size={15} />
            {hosting ? "New uploads start private. " : ""}Adding a video never
            sends an email.
          </p>
        </div>
      )}
      <dialog
        className={s.modal}
        ref={modal}
        aria-labelledby="film-title"
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <div className={s.heading}>
          <span className={s.kicker}>Video delivery</span>
          <button
            type="button"
            className={s.open}
            disabled={busy}
            aria-label="Close"
            onClick={() => modal.current?.close()}
          >
            <X size={18} />
          </button>
        </div>
        <h2 id="film-title">
          {edit
            ? editText[edit.action][0]
            : source
              ? sources[source].name
              : "Add video"}
        </h2>
        {!edit && !source ? (
          picker
        ) : (
          <form key={formVersion} className={s.form} onSubmit={submit}>
            {edit ? (
              <>
                <b className="break-words">{edit.label}</b>
                <p className={s.hint}>
                  {editText[edit.action][1]}
                  {edit.action === "remove" && edit.hosted
                    ? " The hosted copy will be permanently deleted."
                    : ""}
                </p>
                {edit.action === "rename" && (
                  <label>
                    Display name
                    <input
                      name="title"
                      required
                      maxLength={100}
                      defaultValue={edit.label}
                    />
                  </label>
                )}
              </>
            ) : (
              source && (
                <>
                  {source === "dropbox" && (
                    <>
                      {notice && (
                        <p role="status" className={s.notice}>
                          {notice}
                        </p>
                      )}
                      <p className={s.hint}>
                        Paste one file link per video. The display name is the
                        title clients click in the email.
                      </p>
                    </>
                  )}
                  {source === "mp4" ? (
                    <label>
                      Choose MP4 files
                      <input
                        type="file"
                        required
                        multiple
                        accept=".mp4,video/mp4"
                        onChange={(event) =>
                          setFiles(Array.from(event.currentTarget.files ?? []))
                        }
                      />
                    </label>
                  ) : (
                    <label>
                      {source === "dropbox"
                        ? "Dropbox file or folder"
                        : "Video link"}
                      <input
                        required
                        type="url"
                        name="url"
                        autoComplete="off"
                        autoFocus={source === "dropbox"}
                        onChange={(e) => {
                          if (source === "dropbox")
                            setFileTitle(dropboxFileTitle(e.target.value));
                        }}
                        maxLength={2048}
                        placeholder={sources[source].url}
                      />
                    </label>
                  )}
                  {files.length < 2 ? (
                    <label>
                      Display name <span className={s.hint}>(optional)</span>
                      <input
                        name="title"
                        maxLength={100}
                        placeholder={
                          files[0]
                            ? movieName(files[0])
                            : source === "dropbox"
                              ? fileTitle || "Carousel or Walkthrough"
                              : "Property film"
                        }
                      />
                    </label>
                  ) : (
                    <p>
                      {files.length} videos selected. File names will become
                      titles. You can rename them after upload.
                    </p>
                  )}
                  {source === "dropbox" && (
                    <fieldset>
                      <legend>Include as</legend>
                      <label className={s.check}>
                        <input type="checkbox" name="download" defaultChecked />
                        Download link
                      </label>
                      <label className={s.check}>
                        <input type="checkbox" name="play" />
                        Play in page
                      </label>
                    </fieldset>
                  )}
                  {source === "link" && (
                    <label className={s.check}>
                      <input type="checkbox" name="play" />
                      Use as a viewing link instead of a download
                    </label>
                  )}
                  <p className={s.hint}>{sources[source].hint}</p>
                </>
              )
            )}
            {formError && (
              <p role="alert" className={s.error}>
                {formError}
              </p>
            )}
            <button type="submit" disabled={busy} className={s.primary}>
              {busy
                ? "Saving…"
                : edit
                  ? editText[edit.action][0]
                  : source === "mp4"
                    ? "Upload privately"
                    : "Add to delivery"}
            </button>
            {!edit && source === "dropbox" && (
              <button
                type="submit"
                name="another"
                disabled={busy}
                className={s.secondary}
              >
                <Plus size={16} />
                Save and add another
              </button>
            )}
            {!edit && (
              <button
                type="button"
                disabled={busy}
                className={s.text}
                onClick={() => open()}
              >
                Change source
              </button>
            )}
          </form>
        )}
      </dialog>
    </section>
  );
}
