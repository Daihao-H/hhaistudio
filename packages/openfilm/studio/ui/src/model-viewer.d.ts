/**
 * `<model-viewer>` 是 @google/model-viewer 注册的 custom element；React 只把它当普通标签渲染，
 * 这里补上属性的类型，避免 JSX 报未知标签。
 */
import type React from 'react';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'model-viewer': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string;
        poster?: string;
        alt?: string;
        'camera-controls'?: boolean;
        'auto-rotate'?: boolean;
        'auto-rotate-delay'?: number;
        'rotation-per-second'?: string;
        'shadow-intensity'?: string;
        'shadow-softness'?: string;
        exposure?: string;
        'environment-image'?: string;
        'camera-orbit'?: string;
        'field-of-view'?: string;
        'animation-name'?: string;
        'animation-crossfade-duration'?: number;
        'interaction-prompt'?: 'auto' | 'none';
        loading?: 'auto' | 'lazy' | 'eager';
      };
    }
  }
}
