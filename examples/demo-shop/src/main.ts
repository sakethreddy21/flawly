import { startShop, type ShopMode } from "./server.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const mode = arg("mode") ?? "working";
if (mode !== "working" && mode !== "broken") {
  console.error('Use --mode=working or --mode=broken');
  process.exit(1);
}
const shop = await startShop({ mode: mode as ShopMode, port: Number(arg("port") ?? 4173) });
// The mode is printed here only. No page, header or script reveals it.
console.log(`Demo shop (${mode}) is running at ${shop.url}`);
