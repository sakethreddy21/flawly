import { answer } from "../../../../../src/server/get.ts";

type Context = { params: Promise<{ id: string }> };
export const POST = (request: Request, { params }: Context) => answer(request, async (studio) => studio.stop((await params).id));
