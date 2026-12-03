import { CardScreen } from "@/components/CardScreen";

export default async function Layout({ params, children }: LayoutProps<"/cards/[card]">) {
  const { card } = await params;
  return (
    <>
      <CardScreen card={decodeURIComponent(card)} />
      {children}
    </>
  );
}
