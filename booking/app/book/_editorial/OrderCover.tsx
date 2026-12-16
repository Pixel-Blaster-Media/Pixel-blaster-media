import cards from "./cards.json";

const art: Record<string, { photo: string }> = cards;
export default function OrderCover({slug, title}: {slug: string; title: string}) {
  const photo = art[slug]?.photo ?? "stone-timber-fireplace.webp";
  return <div className="pbm-order-cover" aria-hidden="true" style={{ backgroundImage:
    `linear-gradient(0deg, #111110dc, transparent 94%),url("/book/editorial/${photo}")` }}>
    <small>Your shoot</small><span>{title}</span>
  </div>;
}
