import { splitProps, type JSX } from 'solid-js';

import { cn } from '@/lib/utils';

type DivProps = JSX.HTMLAttributes<HTMLDivElement>;
type HeadingProps = JSX.HTMLAttributes<HTMLHeadingElement>;
type ParagraphProps = JSX.HTMLAttributes<HTMLParagraphElement>;

export function Card(props: DivProps) {
  const [local, rest] = splitProps(props, ['class']);

  return (
    <div
      class={cn('rounded-xl border bg-card text-card-foreground shadow', local.class)}
      {...rest}
    />
  );
}

export function CardHeader(props: DivProps) {
  const [local, rest] = splitProps(props, ['class']);

  return <div class={cn('flex flex-col space-y-1.5 p-6', local.class)} {...rest} />;
}

export function CardTitle(props: HeadingProps) {
  const [local, rest] = splitProps(props, ['class']);

  return (
    <h3
      class={cn('font-semibold leading-none tracking-tight', local.class)}
      {...rest}
    />
  );
}

export function CardDescription(props: ParagraphProps) {
  const [local, rest] = splitProps(props, ['class']);

  return <p class={cn('text-sm text-muted-foreground', local.class)} {...rest} />;
}

export function CardContent(props: DivProps) {
  const [local, rest] = splitProps(props, ['class']);

  return <div class={cn('p-6 pt-0', local.class)} {...rest} />;
}

export function CardFooter(props: DivProps) {
  const [local, rest] = splitProps(props, ['class']);

  return <div class={cn('flex items-center p-6 pt-0', local.class)} {...rest} />;
}
