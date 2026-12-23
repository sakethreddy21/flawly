import { RunScreen } from "../../../src/ui/run.tsx";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <RunScreen id={decodeURIComponent((await params).id)} />;
}
