import { Page, Trouble } from "../src/ui/parts.tsx";

export default function NotFound() {
  return (
    <Page>
      <Trouble message="There is no page at this address." />
    </Page>
  );
}
