import { z } from "zod";
import { answer } from "../../../src/server/get.ts";

const Input = z.object({ url: z.string().max(2_000), ai: z.enum(["claude", "scripted"]), permission: z.boolean() });

export const POST = (request: Request) => answer(request, async (studio) => studio.startMap(Input.parse(await request.json())));
