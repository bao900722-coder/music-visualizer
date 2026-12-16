import LegalDoc from "./LegalDoc";
import type { NativeRouteProps } from "./registry";

export default function TermsPage({ content }: NativeRouteProps) {
  return <LegalDoc content={content} current="/terms/" />;
}
