import LegalDoc from "./LegalDoc";
import type { NativeRouteProps } from "./registry";

export default function RefundPage({ content }: NativeRouteProps) {
  return <LegalDoc content={content} current="/refund/" />;
}
