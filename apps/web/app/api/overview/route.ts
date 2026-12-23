import { answer } from "../../../src/server/get.ts";

export const dynamic = "force-dynamic";
export const GET = (request: Request) => answer(request, (studio) => studio.overview());
