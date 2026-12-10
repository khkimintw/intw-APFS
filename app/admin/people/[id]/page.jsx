'use client';
import { use } from 'react';
import PersonProfileView from '../../../../components/people/PersonProfileView';
export default function Page({ params }) { const { id } = use(params); return <PersonProfileView id={id} />; }
