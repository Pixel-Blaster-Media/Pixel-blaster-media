import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Check your email",
};

export default async function CheckEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string }>;
}) {
  const params = await searchParams;
  return (
    <div className="space-y-6">
      <p className="text-xs uppercase tracking-[0.2em] text-realtor-primary">
        ✓ Sent
      </p>
      <h1 className="text-3xl font-bold text-realtor-text">Check your inbox</h1>
      <p className="text-realtor-muted">
        If an account exists for{" "}
        <span className="text-realtor-text">
          {params.email ?? "that email"}
        </span>
        , we sent a sign-in link to your primary account inbox. Open the newest link in this same browser on this device within an hour.
      </p>
      <p className="text-sm text-realtor-muted">
        Missing the email? Check Spam or Junk and mark the message as not spam
        if you find it there. For help, email{" "}
        <a
          href="mailto:Info@PixelBlasterMedia.com"
          className="text-realtor-primary underline"
        >
          Info@PixelBlasterMedia.com
        </a>
        .
      </p>
    </div>
  );
}
