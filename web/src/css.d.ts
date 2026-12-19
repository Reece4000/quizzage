import 'react';

// Our own CSS variables, in style={{ }}.
declare module 'react' {
  interface CSSProperties {
    '--part'?: number;
  }
}
