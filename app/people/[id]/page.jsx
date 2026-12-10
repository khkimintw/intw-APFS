'use client';
import { use } from 'react';
import PeopleRedirect from '../../../components/people/PeopleRedirect';
export default function Page({ params }) { const { id } = use(params); return <PeopleRedirect id={id} />; }
