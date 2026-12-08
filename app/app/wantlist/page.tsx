import { Suspense } from "react";
import { WantlistView } from "@/components/wantlist";

export const metadata = { title: "Wantlist · Crate" };

export default function Page() {
  return (
    <Suspense>
      <WantlistView />
    </Suspense>
  );
}
