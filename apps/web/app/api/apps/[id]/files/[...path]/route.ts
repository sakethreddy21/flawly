import { sendFile } from "../../../../../../src/server/files.ts";
import { checkCaller, failure, getStudio } from "../../../../../../src/server/get.ts";

type Context = { params: Promise<{ id: string; path: string[] }> };

export async function GET(request: Request, { params }: Context) {
  try {
    checkCaller(request);
    const { id, path } = await params;
    return sendFile(request, (await getStudio()).file("apps", id, path.join("/")));
  } catch (error) {
    return failure(error);
  }
}
