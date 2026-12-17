import type {Room, Style} from "./options";

export type RoomPhoto = {id: string; url: string};
export type RoomPlan = {batchId: string; bookingId: string; room: Room; style: Style; ids: string[]};
export type RoomResult = {
  file: Blob; url: string; receipt: string; approved: boolean; saved: boolean; expires: number;
};

async function jpegField(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the reference."));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(blob);
  });
}

export async function stageAngle(root: string, plan: RoomPlan, imageId: string, signal: AbortSignal, reference?: RoomResult) {
  const first = plan.ids[0] === imageId;
  if (!first && (!reference?.approved || reference.expires <= Date.now())) {
    throw new Error("The reference is missing or expired. No new request was made.");
  }
  const match = !first && reference ? {
    reviewed: true, receipt: reference.receipt, referenceJpeg: await jpegField(reference.file),
  } : {};
  const response = await fetch(root + "/room", {
    method: "POST", signal, cache: "no-store", redirect: "error",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({...plan, imageId, confirmed: true, ...match}),
  });
  if (!response.ok) {
    const used = response.headers.get("X-Listing-Studio-Credits-Used");
    const reason = (await response.json().catch(() => null))?.error;
    throw new Error((typeof reason === "string" ? reason : "This angle stopped.") +
      (used === "1" ? " This attempt used 1 credit." : used === "0" ? " No new credit used." : " Credit use is unconfirmed."));
  }
  const receipt = response.headers.get("X-Listing-Studio-Receipt");
  const file = await response.blob();
  if (!receipt || file.type !== "image/jpeg" || !file.size || file.size > 3_000_000 ||
      response.headers.get("X-Photo-Disclosure") !== "virtually staged") {
    throw new Error("The preview could not be verified. A credit may have been used.");
  }
  return {file, receipt, approved: false, saved: false, expires: Date.now() + 1_800_000};
}

export async function saveRoomPhoto(root: string, bookingId: string, sourceId: string, result: RoomResult) {
  if (!result.approved || result.saved) throw new Error("Only approved new photos can be saved.");
  if (Date.now() >= result.expires) throw new Error("The gallery save window has ended. Download the approved JPEG instead.");
  const query = new URLSearchParams({bookingId, sourceId, mode: "stage"});
  const response = await fetch(root + "/copies?" + query, {
    method: "POST", redirect: "error", cache: "no-store", body: result.file,
    headers: {"Content-Type": "image/jpeg", "X-Listing-Studio-Reviewed": "yes", "X-Listing-Studio-Receipt": result.receipt},
  });
  const reply = await response.json().catch(() => null);
  if (!response.ok || reply?.label !== "virtually staged") {
    throw new Error(reply?.error || "Save could not be confirmed. You can try saving again without staging again.");
  }
}
