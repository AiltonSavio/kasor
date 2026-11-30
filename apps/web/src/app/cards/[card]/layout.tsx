import { CardScreen } from "@/components/CardScreen";

/** The borrow run lives across navigation between the Card and its ticket. */
export default async function Layout({ params, children }: LayoutProps<"/cards/[card]">) {
  const { card } = await params;
  return (
    <>
      <CardScreen card={decodeURIComponent(card)} />
      {children}
    </>
  );
}
