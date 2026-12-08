// Served at /_fn/hello on the store's own domain.
// Try it locally with `salesive dev`, then: curl "http://localhost:5173/_fn/hello?name=Ada"
export default async function handler(req: any, res: any, ctx: any) {
  const name = String(req.query.name ?? ctx.customer?.firstName ?? "there");
  res.json({ message: `Hello, ${name}`, store: ctx.store.name });
}
