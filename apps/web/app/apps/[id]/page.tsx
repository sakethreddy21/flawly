import { AppScreen } from "../../../src/ui/app.tsx";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <AppScreen id={decodeURIComponent((await params).id)} />;
}
