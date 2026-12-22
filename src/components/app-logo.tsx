export const APP_NAME = "Tafeltennis App";

// The bat of the app icon (public/icon.svg) with the name of the app, for the top bar and the menu.
export function AppLogo() {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small static SVG, nothing to optimise */}
      <img src="/icon.svg" alt="" width={32} height={32} className="h-8 w-8 shrink-0 rounded-xl" />
      <span className="text-base font-black leading-[1.1] tracking-tight max-[350px]:text-xs lg:text-lg">{APP_NAME}</span>
    </>
  );
}
