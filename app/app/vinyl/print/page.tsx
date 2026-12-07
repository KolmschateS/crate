import { VinylPrint } from "@/components/vinyl-print";

export const metadata = { title: "Print labels · Crate" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <VinylPrint test={(await searchParams).test === "1"} />;
}
