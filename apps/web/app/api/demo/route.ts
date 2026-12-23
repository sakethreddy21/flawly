import { z } from "zod";
import { answer } from "../../../src/server/get.ts";

const Input = z.union([z.object({ reset: z.literal(true) }), z.object({ bugs: z.object({ checkout: z.boolean(), phoneSearch: z.boolean() }) })]);

/** Controls of the sample shop: which bugs it has, and starting over. */
export const POST = (request: Request) =>
  answer(request, async (studio) => {
    const input = Input.parse(await request.json());
    if ("reset" in input) studio.resetDemo();
    else studio.setBugs(input.bugs);
  });
