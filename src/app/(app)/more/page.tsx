import { redirect } from "next/navigation";

// "Meer" became "Ik" (the initials at the top right); old links still work.
export default function MorePage() {
  redirect("/me");
}
