// A machine alone does not identify a token page. Existing Splits still use their own address and recovery routes.
export async function POST(_request: Request) {
  return Response.json(
    {
      ok: false,
      reason: "token-required",
      message: "New Splits require a token page that offers Pack Split.",
    },
    { status: 403 },
  );
}
