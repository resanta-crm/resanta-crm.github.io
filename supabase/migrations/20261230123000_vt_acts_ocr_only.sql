set local lock_timeout='3s';
-- Only new submissions. Keep prior versions and their audit records intact.
alter table vt_acts.proofs add constraint vt_acts_recognition_required
  check ((recognition = 'ocr'
    and confidence between 65 and 100
    and file_page between 1 and 200
    and reading = client_balance) is true) not valid;

