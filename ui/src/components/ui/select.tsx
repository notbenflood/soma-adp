import * as React from "react"
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react"
import { Select as SelectPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"

export const nativeSelectClassName = "w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring"

type NativeSelectProps = React.ComponentProps<"select">;

type NativeOption = {
  label: string;
  value: string;
  index: number;
  disabled: boolean;
  group?: string;
};

function nativeOptions(children: React.ReactNode): NativeOption[] {
  const result: NativeOption[] = [];
  const visit = (nodes: React.ReactNode, group?: string, disabled = false) => {
    React.Children.forEach(nodes, node => {
      if (!React.isValidElement(node)) return;
      const props = node.props as React.ComponentProps<"option">;
      if (node.type === "option") {
        const label = React.Children.toArray(props.children).join("");
        result.push({
          label: props.label ?? label,
          value: String(props.value ?? label),
          index: result.length,
          disabled: disabled || Boolean(props.disabled),
          group,
        });
      } else if (node.type === "optgroup") {
        visit(props.children, props.label, Boolean(props.disabled));
      } else if (node.type === React.Fragment) {
        visit(props.children, group, disabled);
      }
    });
  };
  visit(children);
  return result;
}

/** Styled picker with a hidden form control for native value and change semantics. */
export function NativeSelect({
  children,
  className,
  disabled,
  id,
  onChange,
  onInvalid,
  ref,
  style,
  tabIndex,
  title,
  ...props
}: NativeSelectProps) {
  const nativeRef = React.useRef<HTMLSelectElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const resetting = React.useRef(false);
  const [selection, setSelection] = React.useState(-1);
  const [validationMessage, setValidationMessage] = React.useState("");
  const validationId = React.useId();
  const options = nativeOptions(children);
  React.useImperativeHandle(ref, () => nativeRef.current!, []);
  React.useLayoutEffect(() => {
    setSelection(nativeRef.current?.selectedIndex ?? -1);
    if (validationMessage && nativeRef.current?.validity.valid) setValidationMessage("");
  });
  React.useEffect(() => {
    const select = nativeRef.current;
    const form = select?.form;
    if (!form || !select) return;
    const onReset = () => {
      resetting.current = true;
      queueMicrotask(() => {
        resetting.current = false;
        if (props.value !== undefined) select.value = String(props.value);
        setSelection(select.selectedIndex);
        setValidationMessage("");
      });
    };
    form.addEventListener("reset", onReset, true);
    return () => form.removeEventListener("reset", onReset, true);
  }, [props.form, props.value]);

  const triggerProps = Object.fromEntries(
    Object.entries(props).filter(([key]) => key.startsWith("aria-") || key.startsWith("data-")),
  );
  const selected = options[selection];
  const sections: Array<{ label?: string; items: NativeOption[] }> = [];
  for (const option of options) {
    const last = sections.at(-1);
    if (last && last.label === option.group) last.items.push(option);
    else sections.push({ label: option.group, items: [option] });
  }
  const renderOption = (option: NativeOption) => (
    <SelectItem key={option.index} value={String(option.index)} data-value={option.value} disabled={option.disabled}>
      {option.label}
    </SelectItem>
  );
  const formProps = Object.fromEntries(
    Object.entries(props).filter(([key]) => !key.startsWith("aria-") && !key.startsWith("data-")),
  );
  return (
    // Use the provider without Radix’s extra form control. The select below owns
    // submission, validation and unencoded option values.
    <SelectPrimitive.unstable_Provider
      disabled={disabled || options.length === 0}
      required={props.required}
      dir={props.dir === "rtl" || props.dir === "ltr" ? props.dir : undefined}
      value={selected ? String(selected.index) : ""}
      onValueChange={value => {
        const select = nativeRef.current;
        if (resetting.current || !select || select.selectedIndex === Number(value)) return;
        select.selectedIndex = Number(value);
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }}
    >
      <SelectTrigger
        {...triggerProps}
        ref={triggerRef}
        id={id}
        style={style}
        tabIndex={tabIndex}
        title={title}
        aria-invalid={validationMessage ? true : props["aria-invalid"]}
        aria-describedby={[props["aria-describedby"], validationMessage ? validationId : undefined].filter(Boolean).join(" ") || undefined}
        className={cn(nativeSelectClassName, "min-w-0 justify-between", className)}
      >
        <SelectValue placeholder="Select…" />
      </SelectTrigger>
      <select
        {...formProps}
        hidden
        aria-hidden="true"
        tabIndex={-1}
        disabled={disabled}
        ref={nativeRef}
        onChange={event => {
          setSelection(event.currentTarget.selectedIndex);
          onChange?.(event);
        }}
        onInvalid={event => {
          onInvalid?.(event);
          if (!event.defaultPrevented) {
            event.preventDefault();
            setValidationMessage(event.currentTarget.validationMessage);
            triggerRef.current?.focus();
          }
        }}
      >
        {children}
      </select>
      {validationMessage && <span id={validationId} role="alert" className="block text-xs text-destructive">{validationMessage}</span>}
      <SelectContent
        position="popper"
        align="start"
        aria-label={props["aria-label"]}
        aria-labelledby={props["aria-labelledby"]}
      >
        {sections.map(({ label, items }) => label ? (
          <SelectGroup key={items[0].index}>
            <SelectLabel>{label}</SelectLabel>
            {items.map(renderOption)}
          </SelectGroup>
        ) : items.map(renderOption))}
      </SelectContent>
    </SelectPrimitive.unstable_Provider>
  );
}

// Shared with searchable picker triggers so their size and states match Select.
export const selectTriggerClassName = "border-input data-[placeholder]:text-muted-foreground [&_svg:not([class*='text-'])]:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 dark:hover:bg-input/50 flex w-fit items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-base md:text-sm whitespace-nowrap shadow-xs transition-(--tp-color-box-shadow) outline-none focus-visible:ring-(length:--rad-3) disabled:cursor-not-allowed disabled:opacity-50 data-[size=default]:h-9 data-[size=sm]:h-8 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

export interface SelectPopoverOption {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
  suffix?: React.ReactNode;
  group?: string;
}

export function SelectPopover({
  value,
  onValueChange,
  options = [],
  placeholder = "Select…",
  displayValue,
  "aria-label": ariaLabel,
  "aria-busy": ariaBusy,
  disabled,
  className,
  open: controlledOpen,
  onOpenChange,
  onCloseAutoFocus,
  children,
}: {
  value: string;
  onValueChange?: (value: string) => void;
  options?: readonly SelectPopoverOption[];
  placeholder?: string;
  displayValue?: React.ReactNode;
  "aria-label": string;
  "aria-busy"?: boolean;
  disabled?: boolean;
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onCloseAutoFocus?: React.ComponentProps<typeof PopoverContent>["onCloseAutoFocus"];
  children?: React.ReactNode;
}) {
  const [localOpen, setLocalOpen] = React.useState(false);
  const open = controlledOpen ?? localOpen;
  const setOpen = (next: boolean) => {
    setLocalOpen(next);
    onOpenChange?.(next);
  };
  const contentRef = React.useRef<HTMLDivElement>(null);
  const selected = options.find(option => option.value === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={ariaLabel} aria-haspopup="listbox"
          aria-busy={ariaBusy}
          disabled={disabled} data-size="default"
          onKeyDown={event => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
            }
          }}
          className={cn(selectTriggerClassName, "w-full min-w-0", className)}>
          <span className="min-w-0 truncate text-left">{displayValue ?? selected?.label ?? (value || placeholder)}</span>
          <ChevronDownIcon className="size-4 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent ref={contentRef} align="start"
        onCloseAutoFocus={onCloseAutoFocus}
        className="w-(--radix-popover-trigger-width) max-h-(--radix-popover-content-available-height) overflow-y-auto p-1"
        onOpenAutoFocus={event => {
          if (contentRef.current?.querySelector("input:not(:disabled)")) return;
          event.preventDefault();
          (contentRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]:not(:disabled)')
            ?? contentRef.current?.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)'))?.focus();
        }}
        onKeyDown={event => {
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
            || (event.target instanceof HTMLInputElement && ["Home", "End"].includes(event.key))) return;
          const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)')];
          if (!items.length) return;
          event.preventDefault();
          const current = items.indexOf(document.activeElement as HTMLButtonElement);
          const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
            : current < 0 ? (event.key === "ArrowDown" ? 0 : items.length - 1)
            : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
          items[next]?.focus();
        }}>
        {children ?? <div role="listbox" aria-label={ariaLabel}>
          {options.map((option, index) => <React.Fragment key={option.value}>
            {option.group && option.group !== options[index - 1]?.group && <div className="px-2 py-1 text-xs text-muted-foreground">{option.group}</div>}
            <SelectPopoverItem data-value={option.value} selected={option.value === value}
            disabled={option.disabled} onClick={() => { if (option.value !== value) onValueChange?.(option.value); setOpen(false); }}>
            <span className="min-w-0 truncate">{option.label}</span>
            {option.suffix}
          </SelectPopoverItem></React.Fragment>)}
        </div>}
      </PopoverContent>
    </Popover>
  );
}

export function SelectPopoverItem({ selected, className, ...props }: React.ComponentProps<"button"> & { selected?: boolean }) {
  return <button {...props} type="button" role="option" aria-selected={selected ?? false}
    className={cn("flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-sm outline-none hover:bg-accent/50 focus-visible:bg-accent disabled:cursor-not-allowed disabled:opacity-40", selected && "bg-accent", className)} />;
}

function Select({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />
}

function SelectGroup({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Group>) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />
}

function SelectValue({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />
}

function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & {
  size?: "sm" | "default"
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        selectTriggerClassName,
        className
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className="size-4 opacity-50" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

function SelectContent({
  className,
  children,
  position = "item-aligned",
  align = "center",
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        data-slot="select-content"
        className={cn(
          "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 relative z-50 max-h-(--radix-select-content-available-height) min-w-(--sz-8rem) origin-(--radix-select-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-md border shadow-md",
          position === "popper" &&
            "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
          className
        )}
        position={position}
        align={align}
        {...props}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.Viewport
          className={cn(
            "p-1",
            position === "popper" &&
              "h-(--radix-select-trigger-height) w-full min-w-(--radix-select-trigger-width) scroll-my-1"
          )}
        >
          {children}
        </SelectPrimitive.Viewport>
        <SelectScrollDownButton />
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

function SelectLabel({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn("text-muted-foreground px-2 py-1.5 text-xs", className)}
      {...props}
    />
  )
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "focus:bg-accent focus:text-accent-foreground [&_svg:not([class*='text-'])]:text-muted-foreground relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className
      )}
      {...props}
    >
      <span
        data-slot="select-item-indicator"
        className="absolute right-2 flex size-3.5 items-center justify-center"
      >
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  )
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("bg-border pointer-events-none -mx-1 my-1 h-px", className)}
      {...props}
    />
  )
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      data-slot="select-scroll-up-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1",
        className
      )}
      {...props}
    >
      <ChevronUpIcon className="size-4" />
    </SelectPrimitive.ScrollUpButton>
  )
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      data-slot="select-scroll-down-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1",
        className
      )}
      {...props}
    >
      <ChevronDownIcon className="size-4" />
    </SelectPrimitive.ScrollDownButton>
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
