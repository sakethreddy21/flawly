import { z } from "zod";
import { answer } from "../../../../../../src/server/get.ts";

const text = z.string().trim().min(1).max(500);
const Change = z.object({ name: text, startUrl: text, steps: z.array(text).min(1).max(30), successCondition: text, deleted: z.boolean(), original: z.literal(true) }).partial();

type Context = { params: Promise<{ id: string; flowId: string }> };
export const PATCH = (request: Request, { params }: Context) =>
  answer(request, async (studio) => {
    const { id, flowId } = await params;
    studio.updateFlow(id, flowId, Change.parse(await request.json()));
  });
