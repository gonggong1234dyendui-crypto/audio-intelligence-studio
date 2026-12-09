// A bounded PCM reader for browser engines without an audio decoder.
export function decodeWave(bytes, byteLimit=384*1024*1024) {
  const view=new DataView(bytes);
  if(view.byteLength<44 || view.getUint32(0)!==0x52494646 || view.getUint32(8)!==0x57415645) return null;
  const extent=view.getUint32(4,true)+8;
  if(extent>view.byteLength || extent<44)throw Error('The WAV file is incomplete.');
  let format=null, channels=0, sampleRate=0, bits=0, align=0, start=0, size=0;
  for(let pos=12;pos+8<=extent;) {
    const id=view.getUint32(pos),length=view.getUint32(pos+4,true),body=pos+8;
    if(body+length>extent)throw Error('A WAV chunk exceeds the file size.');
    if(id===0x666d7420 && length>=16) {
      format=view.getUint16(body,true);channels=view.getUint16(body+2,true);
      sampleRate=view.getUint32(body+4,true);align=view.getUint16(body+12,true);bits=view.getUint16(body+14,true);
    }
    if(id===0x64617461 && !start) {start=body;size=length;}
    pos=body+length+(length%2);
  }
  if(!(format===1 && [8,16,24,32].includes(bits) || format===3 && bits===32))return null;
  if(!start || !size || channels<1 || channels>32 || sampleRate<3000 || sampleRate>384000 ||
    align!==channels*bits/8 || size%align)throw Error('The PCM WAV format or frame boundaries are invalid.');
  const length=size/align;
  if(length*channels*4>byteLimit)throw Error('The decoded WAV exceeds the mode memory limit. Import a shorter excerpt.');
  const tracks=Array.from({length:channels},()=>new Float32Array(length));
  let pos=start;
  for(let frame=0;frame<length;frame++)for(let channel=0;channel<channels;channel++) {
    let sample;
    if(format===3)sample=view.getFloat32(pos,true);
    else if(bits===8)sample=(view.getUint8(pos)-128)/128;
    else if(bits===16)sample=view.getInt16(pos,true)/32768;
    else if(bits===24)sample=(view.getUint16(pos,true)+(view.getInt8(pos+2)<<16))/8388608;
    else sample=view.getInt32(pos,true)/2147483648;
    tracks[channel][frame]=Number.isFinite(sample)?sample:0;
    pos+=bits/8;
  }
  return {sampleRate,length,numberOfChannels:channels,duration:length/sampleRate,getChannelData(i){return tracks[i];}};
}
