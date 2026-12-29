// A registration or receipt number identifies a transaction, never a user.
export default function UserId({ code, payer = false }) {
  return <small className="user-id">{code ? (payer ? 'Payer ID' : 'User ID') + ' · ' + code : 'Guest'}</small>
}
