export interface OptionTheme {
  bg: string;
  hover: string;
  bar: string;
  shape: string;
  letter: string;
}

export const OPTION_THEMES: OptionTheme[] = [
  {
    bg: "bg-rose-600",
    hover: "hover:bg-rose-500 active:bg-rose-700",
    bar: "bg-rose-500",
    shape: "▲",
    letter: "A",
  },
  {
    bg: "bg-blue-600",
    hover: "hover:bg-blue-500 active:bg-blue-700",
    bar: "bg-blue-500",
    shape: "◆",
    letter: "B",
  },
  {
    bg: "bg-amber-500",
    hover: "hover:bg-amber-400 active:bg-amber-600",
    bar: "bg-amber-400",
    shape: "●",
    letter: "C",
  },
  {
    bg: "bg-emerald-600",
    hover: "hover:bg-emerald-500 active:bg-emerald-700",
    bar: "bg-emerald-500",
    shape: "■",
    letter: "D",
  },
];
