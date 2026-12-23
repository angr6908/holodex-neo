import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { findTlLang, TL_LANGS, type TlLang } from "@/lib/consts";

// Picks the language a TL script or relay is written in, listed as "日本語 (ja)".
export function TlLangSelect({
  id,
  value,
  onChange,
}: {
  id?: string;
  value: TlLang;
  onChange: (lang: TlLang) => void;
}) {
  return (
    <Select value={value.value} onValueChange={(next) => onChange(findTlLang(next))}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {TL_LANGS.map((lang) => (
          <SelectItem key={lang.value} value={lang.value}>
            {`${lang.text} (${lang.value})`}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
