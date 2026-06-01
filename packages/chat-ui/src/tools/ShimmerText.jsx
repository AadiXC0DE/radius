import * as React from 'react';
/**
 * ShimmerText — simple CSS-driven shimmer effect.
 * Pairs with the global `shimmer-text` keyframe defined by host CSS.
 */
export const ShimmerText = ({ children, className = '', }) => (<span className={`shimmer-text ${className}`}>{children}</span>);
