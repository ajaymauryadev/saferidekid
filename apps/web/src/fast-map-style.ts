import type {StyleSpecification} from 'maplibre-gl';

// A small road-and-place style for the same OpenFreeMap vector source used by the
// full styles. The provider's TileJSON supplies the required attribution.
export const fastMapStyle:StyleSpecification={
  version:8,
  glyphs:'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources:{openmaptiles:{type:'vector',url:'https://tiles.openfreemap.org/planet'}},
  layers:[
    {id:'background',type:'background',paint:{'background-color':'#f8f5ef'}},
    {id:'wood',type:'fill',source:'openmaptiles','source-layer':'landcover',filter:['==',['get','class'],'wood'],paint:{'fill-color':'#e4efda'}},
    {id:'grass',type:'fill',source:'openmaptiles','source-layer':'landcover',filter:['==',['get','class'],'grass'],paint:{'fill-color':'#edf2df'}},
    {id:'residential',type:'fill',source:'openmaptiles','source-layer':'landuse',filter:['==',['get','class'],'residential'],paint:{'fill-color':'#eeebe5'}},
    {id:'water',type:'fill',source:'openmaptiles','source-layer':'water',paint:{'fill-color':'#bddced'}},
    {id:'waterways',type:'line',source:'openmaptiles','source-layer':'waterway',paint:{'line-color':'#a4cde3','line-width':['interpolate',['linear'],['zoom'],8,1,15,3]}},
    {id:'road-casing',type:'line',source:'openmaptiles','source-layer':'transportation',paint:{'line-color':'#d3c8b9','line-width':['interpolate',['linear'],['zoom'],8,1.5,15,5]}},
    {id:'roads',type:'line',source:'openmaptiles','source-layer':'transportation',paint:{'line-color':['match',['get','class'],['motorway','trunk','primary'],'#e4a15c',['secondary','tertiary'],'#efc57f','#ffffff'],'line-width':['interpolate',['linear'],['zoom'],8,1,15,3]}},
    {id:'road-names',type:'symbol',source:'openmaptiles','source-layer':'transportation_name',minzoom:12,layout:{'text-field':['coalesce',['get','name_en'],['get','name']],'text-font':['Noto Sans Regular'],'symbol-placement':'line','text-size':11},paint:{'text-color':'#756b61','text-halo-color':'#fff','text-halo-width':1.3}},
    {id:'poi-names',type:'symbol',source:'openmaptiles','source-layer':'poi',minzoom:16,filter:['has','name'],layout:{'text-field':['coalesce',['get','name_en'],['get','name']],'text-font':['Noto Sans Regular'],'text-size':11,'text-max-width':9,'text-padding':1},paint:{'text-color':'#607082','text-halo-color':'#fff','text-halo-width':1.4}},
    {id:'important-poi-names',type:'symbol',source:'openmaptiles','source-layer':'poi',minzoom:14,maxzoom:16,filter:['all',['has','name'],['in',['get','class'],['literal',['school','college','hospital','fuel','bus','railway','town_hall']]]],layout:{'text-field':['coalesce',['get','name_en'],['get','name']],'text-font':['Noto Sans Regular'],'text-size':11,'text-max-width':9,'text-padding':1},paint:{'text-color':'#37647a','text-halo-color':'#fff','text-halo-width':1.4}},
    {id:'minor-place-names',type:'symbol',source:'openmaptiles','source-layer':'place',minzoom:12,filter:['in',['get','class'],['literal',['borough','suburb','quarter','neighbourhood','isolated_dwelling']]],layout:{'text-field':['coalesce',['get','name_en'],['get','name']],'text-font':['Noto Sans Regular'],'text-size':['interpolate',['linear'],['zoom'],12,11,16,13],'text-max-width':9,'text-padding':1},paint:{'text-color':'#4b626d','text-halo-color':'#fff','text-halo-width':1.5}},
    {id:'place-names',type:'symbol',source:'openmaptiles','source-layer':'place',minzoom:6,filter:['in',['get','class'],['literal',['city','town','village','hamlet']]],layout:{'text-field':['coalesce',['get','name_en'],['get','name']],'text-font':['Noto Sans Regular'],'text-size':['interpolate',['linear'],['zoom'],6,10,12,13,16,14],'text-max-width':9,'text-padding':1},paint:{'text-color':'#32444c','text-halo-color':'#fff','text-halo-width':1.5}}
  ]
};
