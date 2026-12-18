export default function MadeBy({ className = '' }) {
  return (
    <p className={`made-by ${className}`.trim()}>
      Created by <strong>HAMZAT OLADAPO</strong>
    </p>
  )
}
