import { CardScreen } from "@/components/CardScreen";

export default async function Layout({ params, children }: LayoutProps<"/cards/[card]">) {
  const { card } = await params;
  return (
    <>
      {children}
      <CardScreen card={decodeURIComponent(card)} />
    </>
  );
}
