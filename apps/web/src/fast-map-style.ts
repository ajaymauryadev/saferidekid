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
    {id:'place-names',type:'symbol',source:'openmaptiles','source-layer':'place',minzoom:6,filter:['in',['get','class'],['literal',['city','town','village','hamlet','locality','suburb']]],layout:{'text-field':['coalesce',['get','name_en'],['get','name']],'text-font':['Noto Sans Regular'],'text-size':['interpolate',['linear'],['zoom'],6,10,12,14,16,16],'text-max-width':8,'text-optional':true},paint:{'text-color':'#32444c','text-halo-color':'#fff','text-halo-width':1.5}},
    {id:'road-names',type:'symbol',source:'openmaptiles','source-layer':'transportation_name',minzoom:13,layout:{'text-field':['coalesce',['get','name_en'],['get','name']],'text-font':['Noto Sans Regular'],'symbol-placement':'line','text-size':11},paint:{'text-color':'#756b61','text-halo-color':'#fff','text-halo-width':1.3}}
  ]
};
