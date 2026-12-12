import "./notification-motion.css";

export default function NotificationBar({
  message,
  tone,
}: {
  message: string;
  tone: "info" | "error";
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`pass-notification pointer-events-none fixed inset-x-4 bottom-6 z-50 mx-auto w-fit max-w-[calc(100%-2rem)] rounded-2xl bg-pass-navy px-6 py-3 text-center text-sm shadow-pass ${tone === "error" ? "text-pass-notice-error" : "text-white"}`}
    >
      {message}
    </div>
  );
}
