import { CardSearch } from "@/components/editor/CardSearch";
import { useLocation, useNavigationType, useSearchParams } from "react-router-dom";

export default function Search() {
  const [params, setParams] = useSearchParams();
  const setCode = params.get("set") ?? "";
  const { state } = useLocation();
  const navigationType = useNavigationType();
  return (
    <div className="h-full min-h-0 min-w-0 w-full overflow-hidden">
      <CardSearch
        key={setCode}
        standalone
        initialSet={setCode}
        focusSignal={navigationType === "PUSH" && state?.focusSearch ? 1 : undefined}
        onSetChange={(code) => {
          if (code === setCode) return;
          setParams(
            (current) => {
              if (code) current.set("set", code);
              else current.delete("set");
              return current;
            },
            { state: { focusSearch: true } },
          );
        }}
      />
    </div>
  );
}
