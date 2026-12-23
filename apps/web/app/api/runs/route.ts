import { z } from "zod";
import { answer } from "../../../src/server/get.ts";

const Input = z.object({
  appId: z.string(),
  flowIds: z.array(z.string()).max(200),
  devices: z.array(z.enum(["desktop", "mobile"])),
  ai: z.enum(["claude", "scripted"]),
  replay: z.boolean(),
});

export const POST = (request: Request) => answer(request, async (studio) => studio.startRun(Input.parse(await request.json())));
