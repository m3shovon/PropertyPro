"use client";

/**
 * PropertyPro - Public site editor shell
 *
 * The primitives every /dashboard/public-site section editor is built from.
 * They exist as one file rather than per-editor markup because the module is
 * five near-identical CMS forms, and the parts that are easy to get subtly
 * wrong — losing a half-typed number, remounting an input mid-keystroke,
 * leaving a control live while a save is in flight — should be got right once.
 *
 * Two rules the editors get for free by using these:
 *   - Everything below <EditorPage> is disabled while it is saving, via
 *     context, so no field has to thread `disabled={saving}` by hand.
 *   - Nothing here holds a copy of the value it renders. The draft lives in
 *     usePublicSiteDraft(); these are controlled components, so a re-render
 *     (a sibling field changing, a toast arriving) can never resurrect an
 *     older value. NumberField is the one exception and says why.
 */

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  ImageOff,
  Loader2,
  Plus,
  Save,
  Trash2,
  Undo2,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  PUBLIC_SITE_ICON_NAMES,
  publicSiteIcon,
  type PublicSiteIconName,
} from "@/lib/public-site/content";

/** Where the module's back-links point unless an editor overrides it. */
const OVERVIEW_HREF = "/dashboard/public-site";

// ---------------------------------------------------------------------------
// Busy context
//
// A save is a whole-form operation: the PUT carries every field, so letting an
// admin keep typing during one produces edits that look saved and are not.
// EditorPage publishes its `saving` flag here and every field opts in, which
// beats passing the flag down through five levels of nested repeaters.
// ---------------------------------------------------------------------------

const EditorBusyContext = React.createContext(false);

export function useEditorBusy(): boolean {
  return React.useContext(EditorBusyContext);
}

/** A field is disabled when it says so OR when the page is mid-save. */
function useFieldDisabled(disabled?: boolean): boolean {
  return useEditorBusy() || !!disabled;
}

// ---------------------------------------------------------------------------
// EditorPage
// ---------------------------------------------------------------------------

export interface EditorPageProps {
  title: string;
  description?: React.ReactNode;
  /** Back-link target; defaults to the module overview. */
  backHref?: string;
  backLabel?: string;
  /** Replaces the body with a skeleton. */
  loading?: boolean;
  /** Disables the whole form and spins the save button. */
  saving?: boolean;
  /** Drives the save bar's indicator, the Save/Discard buttons and the
   *  close-tab warning. */
  dirty?: boolean;
  /** Load/save failure worth keeping on screen after the toast is gone. */
  error?: string | null;
  /** Omit to render a read-only page with no save bar. */
  onSave?: () => void;
  onDiscard?: () => void;
  saveLabel?: string;
  /** Buttons beside the heading (e.g. "View live page"). */
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}

export function EditorPage({
  title,
  description,
  backHref = OVERVIEW_HREF,
  backLabel = "Public site",
  loading = false,
  saving = false,
  dirty = false,
  error = null,
  onSave,
  onDiscard,
  saveLabel = "Save changes",
  headerActions,
  children,
}: EditorPageProps) {
  const canSave = !!onSave && dirty && !saving && !loading;

  // Held in a ref so the two global listeners below never have to be torn down
  // and re-attached on every keystroke that flips `dirty`.
  const stateRef = React.useRef({ canSave, onSave, dirty });
  stateRef.current = { canSave, onSave, dirty };

  // Ctrl/Cmd+S. Writing copy is a long, typing-heavy session and the muscle
  // memory is universal; without this the browser's own "save page" dialog is
  // what an admin gets for trying.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "s" || !(event.metaKey || event.ctrlKey)) return;
      const state = stateRef.current;
      if (!state.canSave) return;
      event.preventDefault();
      state.onSave?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Closing the tab on a half-rewritten home page is unrecoverable — there is
  // no autosave and no draft on the server.
  React.useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!stateRef.current.dirty) return;
      event.preventDefault();
      // Legacy browsers key off the return value rather than preventDefault().
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // beforeunload only covers a real document unload. Every link in the
  // dashboard — the back-link above, the sidebar, the cross-links the editors
  // put in their own descriptions — is a next/link soft navigation, which
  // unmounts this page (and the draft, which lives only in React state)
  // without firing it. Catching the click in the capture phase is the one hook
  // the App Router leaves us: there are no router events to subscribe to, and
  // doing it here rather than per-link keeps the sidebar, the likeliest exit,
  // covered. Browser Back still escapes; the sticky "Unsaved changes"
  // indicator is all that guards it.
  React.useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!stateRef.current.dirty) return;
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const anchor = (event.target as HTMLElement | null)?.closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      // New-tab and cross-origin links leave this page mounted, and so does an
      // in-page hash on the route we are already on.
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.origin !== window.location.origin) return;
      if (anchor.pathname === window.location.pathname) return;
      if (window.confirm("You have unsaved changes. Leave without saving?")) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="space-y-3">
        {backHref && (
          <Link
            href={backHref}
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            {backLabel}
          </Link>
        )}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {description && (
              <p className="max-w-3xl text-sm text-muted-foreground">
                {description}
              </p>
            )}
          </div>
          {headerActions && (
            <div className="flex items-center gap-2">{headerActions}</div>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {loading ? (
        <EditorPageSkeleton />
      ) : (
        <EditorBusyContext.Provider value={saving}>
          <div className="space-y-6">{children}</div>
        </EditorBusyContext.Provider>
      )}

      {onSave && !loading && (
        <div className="sticky bottom-0 z-10 pb-1 pt-2">
          <div className="flex flex-wrap items-center justify-end gap-3 rounded-xl border border-border/60 bg-background/95 px-4 py-3 shadow-lg backdrop-blur">
            <p
              className="mr-auto text-sm text-muted-foreground"
              aria-live="polite"
            >
              {dirty ? (
                <span className="flex items-center gap-2 font-medium text-foreground">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rounded-full bg-amber-500"
                  />
                  Unsaved changes
                </span>
              ) : (
                "All changes saved"
              )}
            </p>
            {onDiscard && (
              <Button
                type="button"
                variant="outline"
                onClick={onDiscard}
                disabled={!dirty || saving}
              >
                <Undo2 className="mr-2 h-4 w-4" />
                Discard
              </Button>
            )}
            <Button type="button" onClick={onSave} disabled={!canSave}>
              {saving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Save className="mr-2 h-4 w-4" />
              )}
              {saveLabel}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function EditorPageSkeleton() {
  return (
    <div className="space-y-6" aria-hidden="true">
      {[0, 1].map((card) => (
        <div key={card} className="space-y-4 rounded-xl border p-6">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-full max-w-lg" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// EditorSection
// ---------------------------------------------------------------------------

export interface EditorSectionProps {
  title: string;
  description?: React.ReactNode;
  /** Lucide component, not an element — rendered at a fixed size. */
  icon?: LucideIcon;
  /** Controls in the card header (a per-section reset, a preview link). */
  actions?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

export function EditorSection({
  title,
  description,
  icon: Icon,
  actions,
  className,
  children,
}: EditorSectionProps) {
  return (
    <Card className={className}>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2 text-base">
              {Icon && <Icon className="h-4 w-4 text-primary" />}
              {title}
            </CardTitle>
            {description && <CardDescription>{description}</CardDescription>}
          </div>
          {actions && (
            <div className="flex items-center gap-2">{actions}</div>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Field shell
// ---------------------------------------------------------------------------

interface FieldShellProps {
  id: string;
  label?: string;
  help?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

function FieldShell({ id, label, help, className, children }: FieldShellProps) {
  return (
    <div className={cn("space-y-1.5", className)}>
      {label && <Label htmlFor={id}>{label}</Label>}
      {children}
      {help && (
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {help}
        </p>
      )}
    </div>
  );
}

/**
 * Stable id per mounted field. Callers may pass their own (to point a label or
 * a test at it); otherwise useId keeps the label/control pair unique even when
 * the same field renders inside twelve repeater rows.
 */
function useFieldId(provided: string | undefined): string {
  const generated = React.useId();
  return provided ?? generated;
}

// ---------------------------------------------------------------------------
// TextField / TextAreaField
// ---------------------------------------------------------------------------

export interface TextFieldProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  help?: React.ReactNode;
  placeholder?: string;
  maxLength?: number;
  type?: React.HTMLInputTypeAttribute;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export function TextField({
  label,
  value,
  onChange,
  help,
  placeholder,
  maxLength = 400,
  type = "text",
  disabled,
  id,
  className,
}: TextFieldProps) {
  const fieldId = useFieldId(id);
  const isDisabled = useFieldDisabled(disabled);
  return (
    <FieldShell id={fieldId} label={label} help={help} className={className}>
      <Input
        id={fieldId}
        type={type}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={isDisabled}
        aria-describedby={help ? `${fieldId}-help` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </FieldShell>
  );
}

export interface TextAreaFieldProps
  extends Omit<TextFieldProps, "type" | "maxLength"> {
  rows?: number;
  maxLength?: number;
}

export function TextAreaField({
  label,
  value,
  onChange,
  help,
  placeholder,
  rows = 3,
  // The resolver's own ceiling; a longer string is truncated on the way in, so
  // stopping the typing here is kinder than silently losing the tail.
  maxLength = 4000,
  disabled,
  id,
  className,
}: TextAreaFieldProps) {
  const fieldId = useFieldId(id);
  const isDisabled = useFieldDisabled(disabled);
  return (
    <FieldShell id={fieldId} label={label} help={help} className={className}>
      <Textarea
        id={fieldId}
        value={value}
        rows={rows}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={isDisabled}
        aria-describedby={help ? `${fieldId}-help` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </FieldShell>
  );
}

// ---------------------------------------------------------------------------
// NumberField
// ---------------------------------------------------------------------------

export interface NumberFieldProps {
  label?: string;
  value: number;
  onChange: (value: number) => void;
  help?: React.ReactNode;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  id?: string;
  className?: string;
}

/**
 * The one field that keeps local state, because a strictly controlled number
 * input cannot be edited: clearing it to retype produces "", Number("") is 0,
 * and the 0 is written straight back into the box. So the raw text is local
 * while it is being typed, the parsed value is pushed up whenever it is a
 * number, and the clamp only lands on blur — clamping per keystroke turns a
 * min of 1 into "you may never delete the last digit".
 */
export function NumberField({
  label,
  value,
  onChange,
  help,
  min,
  max,
  step = 1,
  disabled,
  id,
  className,
}: NumberFieldProps) {
  const fieldId = useFieldId(id);
  const isDisabled = useFieldDisabled(disabled);
  const [text, setText] = React.useState(String(value));

  // Re-sync only when the incoming value is genuinely different from what the
  // box says. Comparing the parsed number (not the string) is what lets "07"
  // or a trailing "." survive while the admin is still typing.
  React.useEffect(() => {
    if (Number(text) !== value) setText(String(value));
    // `text` is intentionally not a dependency: this reacts to the prop, and
    // including it would fight every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const commit = () => {
    const parsed = Number(text);
    if (!Number.isFinite(parsed)) {
      setText(String(value));
      return;
    }
    let next = parsed;
    if (typeof min === "number") next = Math.max(min, next);
    if (typeof max === "number") next = Math.min(max, next);
    setText(String(next));
    if (next !== value) onChange(next);
  };

  return (
    <FieldShell id={fieldId} label={label} help={help} className={className}>
      <Input
        id={fieldId}
        type="number"
        inputMode="numeric"
        value={text}
        min={min}
        max={max}
        step={step}
        disabled={isDisabled}
        aria-describedby={help ? `${fieldId}-help` : undefined}
        onChange={(event) => {
          const raw = event.target.value;
          setText(raw);
          const parsed = Number(raw);
          if (raw.trim() !== "" && Number.isFinite(parsed)) onChange(parsed);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
      />
    </FieldShell>
  );
}

// ---------------------------------------------------------------------------
// SwitchField
// ---------------------------------------------------------------------------

export interface SwitchFieldProps {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  help?: React.ReactNode;
  /** Badge or status text between the copy and the switch. */
  aside?: React.ReactNode;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export function SwitchField({
  label,
  checked,
  onCheckedChange,
  help,
  aside,
  disabled,
  id,
  className,
}: SwitchFieldProps) {
  const fieldId = useFieldId(id);
  const isDisabled = useFieldDisabled(disabled);
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-4 rounded-lg border p-3",
        className,
      )}
    >
      <div className="space-y-0.5">
        <Label htmlFor={fieldId} className="cursor-pointer">
          {label}
        </Label>
        {help && (
          <p id={`${fieldId}-help`} className="text-xs text-muted-foreground">
            {help}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {aside}
        <Switch
          id={fieldId}
          checked={checked}
          disabled={isDisabled}
          aria-describedby={help ? `${fieldId}-help` : undefined}
          onCheckedChange={onCheckedChange}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// IconField
// ---------------------------------------------------------------------------

export interface IconFieldProps {
  label?: string;
  value: PublicSiteIconName;
  onChange: (value: PublicSiteIconName) => void;
  help?: React.ReactNode;
  disabled?: boolean;
  id?: string;
  className?: string;
}

/**
 * Picks from the closed whitelist in content.ts — the stored value is a name
 * the public pages look up in a registry, so an icon that is not in the list
 * renders as a question mark on the live site. Offering exactly the registry
 * is what keeps that from ever happening through the CMS.
 */
export function IconField({
  label = "Icon",
  value,
  onChange,
  help,
  disabled,
  id,
  className,
}: IconFieldProps) {
  const fieldId = useFieldId(id);
  const isDisabled = useFieldDisabled(disabled);
  return (
    <FieldShell id={fieldId} label={label} help={help} className={className}>
      <Select
        value={value}
        disabled={isDisabled}
        onValueChange={(next) => onChange(next as PublicSiteIconName)}
      >
        <SelectTrigger
          id={fieldId}
          aria-describedby={help ? `${fieldId}-help` : undefined}
        >
          <SelectValue placeholder="Choose an icon" />
        </SelectTrigger>
        <SelectContent className="max-h-72">
          {PUBLIC_SITE_ICON_NAMES.map((name) => {
            const Icon = publicSiteIcon(name);
            return (
              <SelectItem key={name} value={name}>
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{name}</span>
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
    </FieldShell>
  );
}

// ---------------------------------------------------------------------------
// ImageField
// ---------------------------------------------------------------------------

export interface ImageFieldProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  help?: React.ReactNode;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export function ImageField({
  label = "Image",
  value,
  onChange,
  help,
  placeholder = "/landing/hero.jpg",
  disabled,
  id,
  className,
}: ImageFieldProps) {
  const fieldId = useFieldId(id);
  const isDisabled = useFieldDisabled(disabled);
  const [broken, setBroken] = React.useState(false);

  // A typo in a path is otherwise invisible until someone loads the public
  // page, so the preview retries from scratch on every edit.
  React.useEffect(() => setBroken(false), [value]);

  return (
    <FieldShell id={fieldId} label={label} help={help} className={className}>
      <div className="flex items-start gap-3">
        <div className="flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/40">
          {value && !broken ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={value}
              alt=""
              className="h-full w-full object-cover"
              onError={() => setBroken(true)}
            />
          ) : (
            <ImageOff
              className="h-5 w-5 text-muted-foreground"
              aria-hidden="true"
            />
          )}
        </div>
        <div className="flex-1">
          <Input
            id={fieldId}
            value={value}
            placeholder={placeholder}
            maxLength={400}
            disabled={isDisabled}
            aria-describedby={help ? `${fieldId}-help` : undefined}
            onChange={(event) => onChange(event.target.value)}
          />
          {value && broken && (
            <p className="mt-1 text-xs text-amber-600 dark:text-amber-500">
              This path did not load. Check the file exists in /public.
            </p>
          )}
        </div>
      </div>
    </FieldShell>
  );
}

// ---------------------------------------------------------------------------
// RepeaterField
// ---------------------------------------------------------------------------

export interface RepeaterItemContext<T> {
  item: T;
  index: number;
  /** Shallow-merge fields into this row. */
  update: (patch: Partial<T>) => void;
  /** Replace the row outright — for rows with their own nested array. */
  replace: (next: T) => void;
  /** Already folds in the page-level saving state. */
  disabled: boolean;
}

export interface RepeaterFieldProps<T> {
  label?: string;
  description?: React.ReactNode;
  items: T[];
  onChange: (items: T[]) => void;
  /** Builds the blank row "Add" appends. */
  createItem: () => T;
  renderItem: (context: RepeaterItemContext<T>) => React.ReactNode;
  /** Row header text; falls back to "<singular> N". */
  itemTitle?: (item: T, index: number) => string;
  /** The resolver's cap for this list — Add disables at it. */
  max?: number;
  singular?: string;
  addLabel?: string;
  emptyMessage?: string;
  disabled?: boolean;
  className?: string;
}

export function RepeaterField<T>({
  label,
  description,
  items,
  onChange,
  createItem,
  renderItem,
  itemTitle,
  max,
  singular = "Item",
  addLabel,
  emptyMessage = "Nothing here yet.",
  disabled,
  className,
}: RepeaterFieldProps<T>) {
  const isDisabled = useFieldDisabled(disabled);
  const listRef = React.useRef<HTMLDivElement>(null);
  // Set by a move, consumed by the effect below.
  const [pendingFocus, setPendingFocus] = React.useState<{
    index: number;
    action: "up" | "down";
  } | null>(null);
  const atMax = typeof max === "number" && items.length >= max;

  // Reordering with Radix-free plain buttons means the button that was clicked
  // now belongs to a different row, so focus has to be moved to follow the
  // item. Without this, keyboard users lose their place after every move and
  // screen readers announce the wrong row.
  React.useEffect(() => {
    if (!pendingFocus) return;
    const selector = `[data-repeater-row="${pendingFocus.index}"] [data-repeater-action="${pendingFocus.action}"]`;
    const target = listRef.current?.querySelector<HTMLButtonElement>(selector);
    // Falls back to the opposite control at the ends of the list, where the
    // button that was just used is now disabled and cannot take focus.
    const fallback = listRef.current?.querySelector<HTMLButtonElement>(
      `[data-repeater-row="${pendingFocus.index}"] [data-repeater-action]:not([disabled])`,
    );
    (target && !target.disabled ? target : fallback)?.focus();
    setPendingFocus(null);
  }, [pendingFocus]);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length) return;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
    setPendingFocus({ index: to, action: to < from ? "up" : "down" });
  };

  return (
    <div className={cn("space-y-3", className)}>
      {(label || description) && (
        <div className="space-y-1">
          {label && (
            <p className="text-sm font-medium leading-none">{label}</p>
          )}
          {description && (
            <p className="text-xs text-muted-foreground">{description}</p>
          )}
        </div>
      )}

      <div ref={listRef} className="space-y-3">
        {items.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            {emptyMessage}
          </p>
        ) : (
          items.map((item, index) => (
            // Keyed by position on purpose. The rows are plain content objects
            // with no stable id, and every edit produces a fresh object — a
            // key derived from the item would remount the input being typed in
            // and drop focus on the first keystroke.
            <div
              key={index}
              data-repeater-row={index}
              className="space-y-3 rounded-lg border p-3 sm:p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  {itemTitle?.(item, index) || `${singular} ${index + 1}`}
                </p>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    data-repeater-action="up"
                    disabled={isDisabled || index === 0}
                    aria-label={`Move ${singular.toLowerCase()} ${index + 1} up`}
                    onClick={() => move(index, index - 1)}
                  >
                    <ChevronUp className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    data-repeater-action="down"
                    disabled={isDisabled || index === items.length - 1}
                    aria-label={`Move ${singular.toLowerCase()} ${
                      index + 1
                    } down`}
                    onClick={() => move(index, index + 1)}
                  >
                    <ChevronDown className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground hover:text-destructive"
                    data-repeater-action="remove"
                    disabled={isDisabled}
                    aria-label={`Remove ${singular.toLowerCase()} ${index + 1}`}
                    onClick={() =>
                      onChange(items.filter((_, i) => i !== index))
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              {renderItem({
                item,
                index,
                disabled: isDisabled,
                update: (patch) =>
                  onChange(
                    items.map((current, i) =>
                      i === index ? { ...current, ...patch } : current,
                    ),
                  ),
                replace: (next) =>
                  onChange(
                    items.map((current, i) => (i === index ? next : current)),
                  ),
              })}
            </div>
          ))
        )}
      </div>

      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isDisabled || atMax}
          onClick={() => onChange([...items, createItem()])}
        >
          <Plus className="mr-1 h-4 w-4" />
          {addLabel || `Add ${singular.toLowerCase()}`}
        </Button>
        {typeof max === "number" && (
          <span className="text-xs text-muted-foreground">
            {items.length} of {max}
          </span>
        )}
      </div>
    </div>
  );
}
