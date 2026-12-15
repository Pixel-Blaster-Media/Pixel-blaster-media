"use client";

import { createContext, Suspense, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

type Contact = {
  contactName: string;
  email: string;
  phone: string;
  brokerage: string;
  notes: string;
};

type DraftContact = { draft: string; scope: string; fields: Contact };
function createContactCache() {
  let saved: DraftContact | null = null;
  return {
    read: (): DraftContact | null => saved,
    write: (value: DraftContact | null) => { saved = value; },
  };
}
const BookingContact = createContext<ReturnType<typeof createContactCache> | null>(null);

// Only this mounted wizard can see these fields. Never serialize them to
// navigation state, cookies, storage, or the server before submission.
export default function BookingContactProvider({ children }: { children: ReactNode }) {
  const [cache] = useState(createContactCache);
  return (
    <BookingContact.Provider value={cache}>
      <Suspense fallback={null}><ContactLifetime /></Suspense>
      {children}
    </BookingContact.Provider>
  );
}

function ContactLifetime() {
  const cache = useContext(BookingContact);
  const draft = useSearchParams().get("draft");
  const path = usePathname();
  useEffect(() => {
    if (!cache) return;
    if (cache.read()?.draft !== draft || path === "/book/success") cache.write(null);
    const logout = (event: Event) => {
      if (event.target instanceof HTMLFormElement && event.target.matches("[data-pixel-logout]")) {
        cache.write(null);
      }
    };
    document.addEventListener("submit", logout, true);
    return () => document.removeEventListener("submit", logout, true);
  }, [cache, draft, path]);
  return null;
}

export function useBookingContact(draft: string | null, scope: string, completed: boolean, initial: Contact) {
  const cache = useContext(BookingContact);
  const [fields, setFields] = useState(() => {
    const saved = cache?.read();
    return !completed && draft && saved?.draft === draft && saved.scope === scope ? saved.fields : initial;
  });
  useEffect(() => {
    if (!cache) return;
    cache.write(draft && !completed ? { draft, scope, fields } : null);
  }, [cache, draft, scope, fields, completed]);

  function change(field: keyof Contact, value: string) {
    setFields(previous => ({ ...previous, [field]: value }));
  }
  return { fields, change };
}
