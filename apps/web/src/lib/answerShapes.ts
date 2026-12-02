export interface OptionTheme {
  bg: string;
  hover: string;
  bar: string;
  shape: string;
  letter: string;
}

export const OPTION_THEMES: OptionTheme[] = [
  {
    bg: "bg-[#DC4A3D]",
    hover: "hover:bg-[#C63D31] active:bg-[#B23328]",
    bar: "bg-[#DC4A3D]",
    shape: "▲",
    letter: "A",
  },
  {
    bg: "bg-[#2563EB]",
    hover: "hover:bg-[#1D4ED8] active:bg-[#1E40AF]",
    bar: "bg-[#2563EB]",
    shape: "◆",
    letter: "B",
  },
  {
    bg: "bg-[#D97706]",
    hover: "hover:bg-[#B45309] active:bg-[#92400E]",
    bar: "bg-[#D97706]",
    shape: "●",
    letter: "C",
  },
  {
    bg: "bg-[#1D6F5A]",
    hover: "hover:bg-[#165948] active:bg-[#114638]",
    bar: "bg-[#1D6F5A]",
    shape: "■",
    letter: "D",
  },
];
