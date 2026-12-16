import LegalDoc from "./LegalDoc";
import type { NativeRouteProps } from "./registry";

export default function PrivacyPage({ content }: NativeRouteProps) {
  return <LegalDoc content={content} current="/privacy/" />;
}
