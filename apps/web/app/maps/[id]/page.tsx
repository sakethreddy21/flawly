import { MapScreen } from "../../../src/ui/map.tsx";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <MapScreen id={decodeURIComponent((await params).id)} />;
}
