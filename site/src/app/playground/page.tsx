import Playground from "./Playground";
import { pnlPlayground } from "@/lib/pnl-playground";

export default function PlaygroundPage() {
  return <Playground additional={pnlPlayground()} />;
}
