// The tournament screens use the whole width of a laptop screen (the rest of the app stays narrow),
// next to the side menu of 15rem.
// No transform here: that would pin dialogs (position: fixed) to this box instead of the screen.
export const WIDE =
  "relative left-1/2 -ml-[min(45rem,calc(50vw-1rem))] w-[min(90rem,calc(100vw-2rem))] "
  + "lg:not-print:-ml-[min(45rem,calc(50vw-8.5rem))] lg:not-print:w-[min(90rem,calc(100vw-17rem))]";
