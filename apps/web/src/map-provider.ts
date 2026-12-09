export type MapPoint={latitude:number;longitude:number};
export type DevicePoint=MapPoint&{accuracy:number;timestamp:number};
import {fastMapStyle} from './fast-map-style';
export const mapStyle=import.meta.env.VITE_MAP_STYLE_URL||fastMapStyle;
// Verified OpenStreetMap town point for the initial regional view, never a user GPS fix.
export const regionalOverview:MapPoint={latitude:28.235056,longitude:80.8597376};
export function validPoint(point:MapPoint|null|undefined):point is MapPoint{return !!point&&Number.isFinite(point.latitude)&&Number.isFinite(point.longitude)&&Math.abs(point.latitude)<=90&&Math.abs(point.longitude)<=180;}
export function asLngLat(point:MapPoint):[number,number]{return [point.longitude,point.latitude];}
