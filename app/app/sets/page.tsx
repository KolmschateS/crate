import { redirect } from "next/navigation";

/** Sets live in the Library now: a gig is a playlist folder in 02 Gigs, opened in a pane with Set view. */
export default function Page() {
  redirect("/library?from=sets");
}
