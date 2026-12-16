// EUI ships these icon modules without type declarations.
declare module '@elastic/eui/es/components/icon/icon' {
  export const appendIconComponentCache: (iconTypeToIconComponentMap: Record<string, unknown>) => void;
}

declare module '@elastic/eui/es/components/icon/assets/*' {
  export const icon: unknown;
}
