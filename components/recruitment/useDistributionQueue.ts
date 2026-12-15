'use client';

import { getStoredUser } from '@/lib/clientSession';
import { authFetch } from '@/lib/authFetch';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { adminCanAccessRecruitment, parseLimitedFeatures } from '@/lib/adminFeatureAccess';


export function useDistributionQueue(){
 const [owner,setOwner]=useState('');
 useEffect(()=>{
   const u=getStoredUser();
   if(u && (u.role==='recruitment_manager'||(u.role==='admin'&&(parseLimitedFeatures(u.permissions)===null||adminCanAccessRecruitment(u.permissions))))) setOwner(u.role+'-'+u.code);
 },[]);
  return useQuery({
    enabled: !!owner, queryKey: ['recruitment','pending-distribution',owner],
    refetchInterval: 90000, retry: 1,
    queryFn: async () => {
      const res = await authFetch('/api/recruitment-v2/distribution');
      const json = await res.json();
      if (!json.success || !Array.isArray(json.data?.awaiting)) throw new Error();
      const rows = json.data.awaiting as {activationDate:string;issue?:string|null}[];
      return {issues: rows.filter(r=>r.issue).length, count: rows.length, oldest: rows.map(r=>r.activationDate).filter(Boolean).sort()[0]};
    }
  });
}