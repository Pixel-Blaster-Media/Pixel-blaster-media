import type { ReactNode } from "react";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="pixel-app-skin auth-earth realtor-theme realtor-backdrop flex min-h-[calc(100svh-13rem)] max-w-full items-center justify-center py-6">
      <div className="mx-auto w-full max-w-md">
        <div className="realtor-elevated-panel rounded-2xl p-5 sm:p-6 md:p-8">
          {children}
        </div>
      </div>
    </div>
  );
}
