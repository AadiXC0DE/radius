'use client';
import * as React from 'react';
import { AttachmentCard } from './AttachmentCard';
export function PageReferenceCard({ title, subtitle, icon, elevation = 'subtle', onRemove, }) {
    return (<AttachmentCard title={title} subtitle={subtitle} subtitleAttribute={subtitle} leading={icon} elevation={elevation === 'none' ? 'default' : 'subtle'} onRemove={onRemove} removeLabel="Remove page reference"/>);
}
