import LegalDoc from "./LegalDoc";
import type { NativeRouteProps } from "./registry";

export default function CookiesPage({ content }: NativeRouteProps) {
  return <LegalDoc content={content} current="/cookies/" />;
}
