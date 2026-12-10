import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { createFetchContext } from "../../../server/_core/context";
import { appRouter } from "../../../server/routers";

const handler = (request: Request) =>
  fetchRequestHandler({
    endpoint: "/api/trpc",
    req: request,
    router: appRouter,
    createContext: () => createFetchContext(request),
  });

export { handler as GET, handler as POST };
