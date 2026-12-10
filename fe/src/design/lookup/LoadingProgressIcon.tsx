export default function LoadingProgressIcon({
  name,
  className = "",
}: {
  name: "pin" | "plane";
  className?: string;
}) {
  const icon =
    name === "pin"
      ? "h-6 w-5 [mask-image:url('/images/design/loading-pin.svg')]"
      : "size-3 rotate-90 [mask-image:url('/images/design/loading-plane.svg')]";
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 bg-current [mask-size:contain] [mask-position:center] [mask-repeat:no-repeat] ${icon} ${className}`}
    />
  );
}
