import { answer } from "../../../../../src/server/get.ts";

type Context = { params: Promise<{ id: string }> };
export const GET = (request: Request, { params }: Context) => answer(request, async (studio) => studio.events((await params).id));
