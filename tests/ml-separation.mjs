export async function separationCheck(backend){
  const id='separation';
  await ml.manager.install(id);
  const source1=await sample('6930-75918-0000.wav');
  const source2=await sample('2277-149896-0033.wav');
  const count=Math.min(source1.length, source2.length);
  const refs=[source1.slice(0,count),source2.slice(0,count)].map(source=>{
    const energy=source.reduce((sum,v)=>sum+v*v,0);
    return source.map(v=>0.1*v/Math.sqrt(energy/count));
  });
  const mixture=refs[0].map((v,i)=>v+refs[1][i]);
  const {sources}=await ml.infer('separate',mixture,{mode:'maximum',backend});
  function score(ref,estimate){
    let dot=0,referencePower=0,estimatePower=0;
    for(let i=0;i<Math.min(ref.length,estimate.length);i++){
      dot+=ref[i]*estimate[i];
      referencePower+=ref[i]**2;
      estimatePower+=estimate[i]**2;
    }
    const projectionPower=dot**2/referencePower;
    return 10*Math.log10(projectionPower/(estimatePower-projectionPower));
  }
  const baseline=refs.map(ref=>score(ref,mixture));
  const sisdr=refs.map(ref=>sources.map(x=>score(ref,x)));
  const improvement=(Math.max(sisdr[0][0]+sisdr[1][1],sisdr[0][1]+sisdr[1][0])-baseline[0]-baseline[1])/2;
  return {id,state:ml.manager.state(id),durationSec:count/16000,baseline,sisdr,improvement,
    ...(improvement<3 || !Number.isFinite(improvement)?{error:'Source separation failed to improve reference SI-SDR.'}:{})};
}
