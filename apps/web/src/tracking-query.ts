import {useEffect,useState} from 'react';
import {useSelector} from 'react-redux';
import {customerApi,type RootState} from './store';
import {trackingKey,trackingPollMs,type TrackingSelection} from './tracking-cache';

export function useTrackingLocation(selection:TrackingSelection,skip=false){
  const [visible,setVisible]=useState(!document.hidden);
  useEffect(()=>{const update=()=>setVisible(!document.hidden);document.addEventListener('visibilitychange',update);return()=>document.removeEventListener('visibilitychange',update);},[]);
  const joined=useSelector((state:RootState)=>!!state.trackingSocket[trackingKey(selection)]);
  const query=customerApi.useLocationQuery(selection,{skip,pollingInterval:trackingPollMs(joined,visible),skipPollingIfUnfocused:true,refetchOnFocus:true,refetchOnReconnect:false});
  useEffect(()=>{const online=()=>{if(!document.hidden&&!skip)query.refetch();};window.addEventListener('online',online);return()=>window.removeEventListener('online',online);},[skip,query.refetch]);
  return query;
}
