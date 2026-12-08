import { Suspense } from "react";
import { LibraryView } from "@/components/library";

export const metadata = { title: "Library · Crate" };

export default function Page() {
  return (
    <Suspense>
      <LibraryView />
    </Suspense>
  );
}
