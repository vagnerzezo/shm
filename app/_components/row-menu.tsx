"use client";

import { Menu } from "@base-ui/react/menu";
import { useRef, useTransition } from "react";
import { ConfirmDialog, type ConfirmDialogProps } from "./confirm-button";
import { MoreVerticalIcon } from "./icons";

const item =
  "flex h-10 w-full cursor-pointer items-center rounded-lg px-3 text-sm font-semibold outline-none select-none data-highlighted:bg-black/5";

export type RowMenuItem = {
  label: string;
  /** Server action chamada com os `fields`, sem confirmação. */
  action: (formData: FormData) => unknown;
  fields: Record<string, string>;
};

/**
 * Menu "⋮" de uma linha (serviço, template, regra): ações simples e, no fim,
 * uma ação destrutiva com janela de confirmação.
 */
export function RowMenu({
  label,
  items,
  danger,
}: {
  /** Nome acessível do botão, ex.: "Mais ações de Corte". */
  label: string;
  items: RowMenuItem[];
  danger?: ConfirmDialogProps & { label: string };
}) {
  // A janela fica fora do menu: o menu some ao escolher o item, a janela continua aberta.
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, startTransition] = useTransition();

  function run({ action, fields }: RowMenuItem) {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    startTransition(async () => {
      await action(data);
    });
  }

  return (
    <>
      <Menu.Root>
        <Menu.Trigger
          aria-label={label}
          disabled={pending}
          className="grid size-9 shrink-0 place-items-center rounded-[10px] text-[#5c5c5a] transition hover:bg-black/5 hover:text-[#121212] focus-visible:outline-2 focus-visible:outline-black disabled:opacity-50 data-popup-open:bg-black/5"
        >
          <MoreVerticalIcon className="size-5" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner align="end" sideOffset={4} className="z-50">
            <Menu.Popup className="min-w-36 rounded-xl border border-black/10 bg-white p-1 text-black shadow-lg outline-none">
              {items.map((i) => (
                <Menu.Item key={i.label} onClick={() => run(i)} className={item}>
                  {i.label}
                </Menu.Item>
              ))}
              {danger && (
                <Menu.Item
                  onClick={() => dialog.current?.showModal()}
                  className={`${item} text-red-700 data-highlighted:bg-red-50`}
                >
                  {danger.label}
                </Menu.Item>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      {danger && <ConfirmDialog dialogRef={dialog} {...danger} />}
    </>
  );
}
